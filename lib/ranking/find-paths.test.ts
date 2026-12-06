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

test('fix 1: the user is never their own target or friend (users.id vs people.id)', async () => {
  const t = seed();
  // The user's own person shows up as a connection and as a requested target.
  t.connections.push({ user_id: 'u_me', person_id: 'me', i_follow: true, follows_me: true, dm_count: 0, last_dm_at: null });
  t.follows.push({ follower_id: 'me', followed_id: 'jess', platform: 'instagram' }, { follower_id: 'jess', followed_id: 'me', platform: 'instagram' });
  const net = new MemoryNetwork(t);
  const r = await findPaths({ user_id: 'u_me', request_id: 'r', target_ids: ['me', 'jess'] }, net, net, { now: NOW });
  assert.ok(!r.paths.some((p) => p.target_id === 'me'), 'no path to yourself');
  assert.ok(!r.paths.some((p) => p.friend_id === 'me'), 'not your own friend');
  assert.ok(!r.targets_without_path.includes('me'), 'self is skipped, not reported');
});

test('fix 2: answers given as a target do not change the yes rate as a friend', async () => {
  const t = seed();
  // Priya answered NO twice when she was the target of someone else's intro.
  t.intros.push(
    { user_id: 'u_x', friend_id: 'z', target_id: 'priya', status: 'declined', target_asked_at: ago(40), target_answer: 'no' },
    { user_id: 'u_x', friend_id: 'z', target_id: 'priya', status: 'declined', target_asked_at: ago(50), target_answer: 'no' },
  );
  const net = new MemoryNetwork(t);
  const h = await net.history('priya');
  assert.equal(h.answered_count, 0);
  assert.equal(h.last_asked_at, ago(40), 'still counts toward the cooldown');
  const r = await findPaths({ user_id: 'u_me', request_id: 'r', target_ids: ['jess'] }, net, net, { now: NOW });
  assert.equal(r.paths[0].friend_id, 'priya');
  assert.equal(r.paths[0].breakdown.yes_rate, 0.5);

  // An open ask as a target still makes Priya unavailable (one open ask per person).
  t.intros.push({ user_id: 'u_x', friend_id: 'z', target_id: 'priya', status: 'asking_target', target_asked_at: ago(1) });
  assert.equal((await net.history('priya')).open_asks, 1);
});

test('fix 10: every proposed intro gets a unique link code', async () => {
  const net = new MemoryNetwork(seed());
  await findPaths({ user_id: 'u_me', request_id: 'r', target_ids: ['jess', 'lena'] }, net, net, { now: NOW });
  const codes = net.t.intros.map((i) => i.link_code);
  assert.equal(codes.length, 4);
  assert.ok(codes.every((c) => typeof c === 'string' && /^[A-Za-z0-9_-]{10}$/.test(c)));
  assert.equal(new Set(codes).size, codes.length);
});

test('proposed intros store the four factors for later fitting', async () => {
  const net = new MemoryNetwork(seed());
  await findPaths({ user_id: 'u_me', request_id: 'r', target_ids: ['jess'] }, net, net, { now: NOW });
  const priya = net.t.intros.find((i) => i.friend_id === 'priya') as unknown as { signals: Record<string, number> };
  assert.deepEqual(priya.signals, { user_friend: 3, friend_target: 3, availability: 1, yes_rate: 0.5 });
});

test('interactions are read for the top 3 routes only, and re-rank them', async () => {
  const t = seed();
  t.connections.push(
    { user_id: 'u_me', person_id: 'lena', i_follow: true, follows_me: true, dm_count: 0, last_dm_at: null },
  );
  t.follows.push({ follower_id: 'lena', followed_id: 'jess', platform: 'x' });
  const net = new MemoryNetwork(t);
  const asked: string[] = [];
  net.interactions = async (friend, target) => {
    asked.push(`${friend}>${target}`);
    return friend === 'omar' ? { replies: 0, mentions: 0, quotes: 0, reposts: 0, likes: 0, last_at: null } : friend === 'lena' ? { replies: 3, mentions: 0, quotes: 0, reposts: 0, likes: 0, last_at: ago(3) } : null;
  };
  const r = await findPaths({ user_id: 'u_me', request_id: 'r', target_ids: ['jess'] }, net, net, { now: NOW });
  // Without interactions: Priya 3×3×0.5 = 4.5, Sam (2+1)×2×0.5 = 3, Lena (2+1)×1×0.5 = 1.5, Omar 0.5.
  // Omar is 4th, so he is never read. Three replies lift Lena to 3×(1+2+0.5)×0.5 = 5.25.
  assert.deepEqual(asked.sort(), ['lena>jess', 'priya>jess', 'sam>jess']);
  assert.equal(r.paths[0].friend_id, 'lena', 'Jess replied to Lena 3 times: Lena now leads');
  assert.match(r.paths[0].reason, /^Jess replied to Lena 3 times this week/);
});

test('a failed or slow interaction read leaves the routes as they were', async () => {
  const net = new MemoryNetwork(seed());
  net.interactions = async () => { throw new Error('SocialCrawl 402: INSUFFICIENT_CREDITS'); };
  const logs: string[] = [];
  const r = await findPaths({ user_id: 'u_me', request_id: 'r', target_ids: ['jess'] }, net, net, { now: NOW, log: (l) => logs.push(l) });
  assert.deepEqual(r.paths.map((p) => p.friend_id), ['priya', 'sam', 'omar']);
  assert.match(logs[0], /INSUFFICIENT_CREDITS/);

  const slow = new MemoryNetwork(seed());
  slow.interactions = () => new Promise(() => undefined);
  const s = await findPaths({ user_id: 'u_me', request_id: 'r', target_ids: ['jess'] }, slow, slow, { now: NOW, interactionsTimeoutMs: 20, log: () => undefined });
  assert.deepEqual(s.paths.map((p) => p.friend_id), ['priya', 'sam', 'omar']);
});
