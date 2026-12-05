import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCandidates } from './build-candidates.ts';
import { evalTarget, summarise } from './metrics.ts';
import type { LabelledTarget } from './metrics.ts';
import { pairedDiff, report, runAll } from './run.ts';
import { VARIANTS, followWeight } from './variants.ts';
import type { EvalCandidate } from './variants.ts';
import { score } from '../../lib/ranking/rank.ts';

const NOW = new Date('2026-12-05T12:00:00Z');
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const H = { open_asks: 0, last_asked_at: null, yes_count: 0, answered_count: 0 };

function cand(id: string, uf: Partial<EvalCandidate['user_friend']>, ft: Partial<EvalCandidate['friend_target']>, extra: Partial<EvalCandidate> = {}): EvalCandidate {
  return {
    friend_id: id, friend_name: id,
    user_friend: { i_follow: false, follows_me: false, dm_count: 0, last_dm_at: null, friend_is_user: false, ...uf },
    friend_target: { connected_before: false, target_follows_friend: false, friend_follows_target: false, ...ft },
    history: { ...H }, ...extra,
  };
}

test('baseline variant matches lib/ranking/rank.ts exactly', () => {
  const cs = [
    cand('a', { dm_count: 3, last_dm_at: ago(5) }, { target_follows_friend: true, friend_follows_target: true }),
    cand('b', { i_follow: true }, { friend_follows_target: true }),
    cand('c', { follows_me: true, i_follow: true, friend_is_user: true }, { connected_before: true }),
  ];
  for (const c of cs) {
    const lib = score({ kind: 'friend', friend_id: c.friend_id, target_id: 't', user_friend: c.user_friend, friend_target: c.friend_target, history: c.history, names: { target: 'T' } }, NOW).score;
    assert.equal(Math.round(VARIANTS.baseline.score(c, NOW) * 1000) / 1000, lib);
  }
});

test('variants change only what they claim to', () => {
  const commenter = cand('x', { i_follow: true }, { friend_follows_target: true }, { comment_count: 8 });
  assert.ok(VARIANTS.engagement.score(commenter, NOW) > VARIANTS.baseline.score(commenter, NOW));
  const contact = cand('y', {}, { target_follows_friend: true }, { in_contacts: true });
  assert.equal(VARIANTS.baseline.score(contact, NOW), 0, 'contacts-only scores 0 in the doc table');
  assert.ok(VARIANTS.contacts.score(contact, NOW) > 0);
  const spray = cand('z', { i_follow: true, follows_me: true }, { friend_follows_target: true }, { friend_following: 6000 });
  assert.ok(VARIANTS.follow_discount.score(spray, NOW) < VARIANTS.baseline.score(spray, NOW));
  assert.equal(followWeight(undefined), 1, 'unknown following count changes nothing');
});

const labelled = (cs: [EvalCandidate, 'ask' | 'maybe' | 'no'][]): LabelledTarget =>
  ({ target_id: 't', target_name: 'T', candidates: cs.map(([c, label]) => ({ ...c, label })) });

test('metrics: top-1, NDCG@3, recall and top-1=no', () => {
  const t = labelled([
    [cand('good', { dm_count: 5, last_dm_at: ago(3) }, { target_follows_friend: true, friend_follows_target: true }), 'ask'],
    [cand('meh', { i_follow: true }, { friend_follows_target: true }), 'maybe'],
    [cand('contact', {}, { target_follows_friend: true }, { in_contacts: true }), 'ask'], // baseline can't suggest
  ]);
  const r = evalTarget(t, VARIANTS.baseline.score, NOW)!;
  assert.equal(r.top1_ask, true);
  assert.equal(r.ask_recall, 0.5);
  const rc = evalTarget(t, VARIANTS.contacts.score, NOW)!;
  assert.equal(rc.ask_recall, 1);
  assert.ok(rc.ndcg3 >= r.ndcg3);
  assert.equal(evalTarget(labelled([[cand('n', { i_follow: true }, { friend_follows_target: true }), 'no']]), VARIANTS.baseline.score, NOW), null);
  const s = summarise([r, rc]);
  assert.equal(s.targets, 2);
});

test('paired bootstrap: identical variants give a zero interval', () => {
  const t = labelled([[cand('g', { dm_count: 1, last_dm_at: ago(2) }, { target_follows_friend: true }), 'ask']]);
  const per = runAll([t, t, t], NOW);
  assert.deepEqual(pairedDiff(per.baseline, per.baseline), { mean: 0, lo: 0, hi: 0 });
  assert.match(report([t], NOW), /baseline/);
});

test('build-candidates joins connections with a targets file', () => {
  const conns = [
    { person_id: 'ig:priya.makes', name: 'Priya', i_follow: true, follows_me: true, dm_count: 40, last_dm_at: ago(4), comment_count: 3, like_count: 30, close_friend: false },
    { person_id: 'ig:omar.h', name: 'Omar', i_follow: true, follows_me: false, dm_count: 0, last_dm_at: null, comment_count: 0, like_count: 0, close_friend: false },
    { person_id: 'ig:stranger', name: 'S', i_follow: true, follows_me: false, dm_count: 0, last_dm_at: null, comment_count: 0, like_count: 0, close_friend: false },
  ];
  const f = buildCandidates(conns, {
    targets: [{ id: 'ig:glambyjess', name: 'Jess', following_count: 640, follows: ['priya.makes'], followed_by: ['priya.makes', 'Omar.H'] }],
    contacts: ['omar.h'], friend_following: { 'omar.h': 5200 },
  });
  const cs = f.targets[0].candidates;
  assert.deepEqual(cs.map((c) => c.friend_id), ['ig:priya.makes', 'ig:omar.h']);
  assert.equal(cs[0].friend_target.target_follows_friend, true);
  assert.equal(cs[1].in_contacts, true);
  assert.equal(cs[1].friend_following, 5200);
});
