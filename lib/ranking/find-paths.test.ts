import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPaths } from './find-paths.ts';
import { MemoryNetwork } from './memory-network.ts';
import type { Tables } from './memory-network.ts';

const NOW = new Date('2026-12-05T12:00:00Z');
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

function seed(): Tables {
  const people = ['me', 'priya', 'sam', 'omar', 'jess', 'lena'].map((id) => ({
    id, name: { me: 'Luke B', priya: 'Priya Shah', sam: 'Sam Okafor', omar: 'Omar H', jess: 'Jess Moreau', lena: 'Lena Park' }[id]!,
  }));
  const conn = (person_id: string, x: Partial<Tables['connections'][0]>) =>
    ({ user_id: 'u_me', person_id, i_follow: true, follows_me: true, dm_count: 0, last_dm_at: null, ...x });
  return {
    people,
    users: [{ id: 'u_me', person_id: 'me' }, { id: 'u_sam', person_id: 'sam' }, { id: 'u_lena', person_id: 'lena' }],
    connections: [conn('priya', { dm_count: 40, last_dm_at: ago(6) }), conn('sam', {}), conn('omar', { follows_me: false })],
    follows: [
      { follower_id: 'priya', followed_id: 'jess', platform: 'instagram' },
      { follower_id: 'jess', followed_id: 'priya', platform: 'instagram' },
      { follower_id: 'jess', followed_id: 'sam', platform: 'instagram' },
      { follower_id: 'omar', followed_id: 'jess', platform: 'instagram' },
    ],
    intros: [],
  };
}

test('find_paths ranks friends for each target and writes proposed intros', async () => {
  const net = new MemoryNetwork(seed());
  const r = await findPaths({ user_id: 'u_me', request_id: 'req1', target_ids: ['jess'] }, net, net, { now: NOW });

  assert.deepEqual(r.paths.map((p) => p.friend_id), ['priya', 'sam', 'omar']);
  assert.equal(r.paths[0].reason, 'Priya and Jess follow each other, and you DMed Priya this week.');
  // Sam is a StanOS user: (2 + 1) × 2 × 0.5 = 3. Omar: 1 × 1 × 0.5.
  assert.equal(r.paths[1].score, 3);
  assert.equal(r.paths[2].score, 0.5);
  assert.deepEqual(net.ensured, ['jess'], 'asked for the following-list job first');

  const proposed = net.t.intros.filter((i) => i.status === 'proposed');
  assert.equal(proposed.length, 3);
  assert.ok(proposed.every((i) => i.request_id === 'req1' && i.user_id === 'u_me'));
});

test('a target who is a StanOS user also gets a direct path', async () => {
  const net = new MemoryNetwork(seed());
  const r = await findPaths({ user_id: 'u_me', request_id: 'r', target_ids: ['lena'] }, net, net, { now: NOW });
  assert.equal(r.paths.length, 1);
  assert.equal(r.paths[0].friend_id, null);
  assert.equal(r.paths[0].reason, 'Lena is on StanOS. No mutual friend, but StanOS can ask Lena directly.');
});

test('targets with no path are reported back', async () => {
  const t = seed();
  t.people.push({ id: 'nobody', name: 'No Body' });
  const net = new MemoryNetwork(t);
  const r = await findPaths({ user_id: 'u_me', request_id: 'r', target_ids: ['nobody', 'jess'] }, net, net, { now: NOW });
  assert.deepEqual(r.targets_without_path, ['nobody']);
});

test('history across all users: an open ask, a past connection and answers change the result', async () => {
  const t = seed();
  t.intros.push(
    // Someone else's open ask to Priya: she waits, so she sorts last.
    { user_id: 'u_other', friend_id: 'priya', target_id: 'x', status: 'asking_friend', friend_asked_at: ago(1) },
    // Omar introduced someone to Jess before and said yes: connected_before (4) and a better yes rate.
    { user_id: 'u_other', friend_id: 'omar', target_id: 'jess', status: 'connected', friend_asked_at: ago(40), friend_answer: 'yes' },
  );
  const net = new MemoryNetwork(t);
  const r = await findPaths({ user_id: 'u_me', request_id: 'r', target_ids: ['jess'] }, net, net, { now: NOW });
  // Omar: 1 (one-way follow) × 4 (connected before) × (1+1)/(1+2) = 2.667, just under Sam's 3.
  assert.deepEqual(r.paths.map((p) => p.friend_id), ['sam', 'omar', 'priya']);
  assert.equal(r.paths[1].score, 2.667);
  assert.match(r.paths[1].reason, /^Omar has introduced people to Jess before/);
  assert.equal(r.paths[2].score, 0);
});

test('perTarget caps paths per target', async () => {
  const net = new MemoryNetwork(seed());
  const r = await findPaths({ user_id: 'u_me', request_id: 'r', target_ids: ['jess'] }, net, net, { now: NOW, perTarget: 1 });
  assert.equal(r.paths.length, 1);
});
