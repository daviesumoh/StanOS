import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availability, friendTargetTie, rankPaths, score, userFriendTie, yesRate } from './rank.ts';
import type { Candidate, FriendTargetSignals, History, Interactions, UserFriendSignals } from './rank.ts';

const NOW = new Date('2026-12-05T12:00:00Z');
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const H = (h: Partial<History> = {}): History => ({ open_asks: 0, last_asked_at: null, yes_count: 0, answered_count: 0, ...h });
const UF = (s: Partial<UserFriendSignals> = {}): UserFriendSignals =>
  ({ i_follow: false, follows_me: false, dm_count: 0, last_dm_at: null, friend_is_user: false, ...s });
const FT = (s: Partial<FriendTargetSignals> = {}): FriendTargetSignals =>
  ({ connected_before: false, target_follows_friend: false, friend_follows_target: false, ...s });
const C = (friend: string, uf: Partial<UserFriendSignals>, ft: Partial<FriendTargetSignals>, h: Partial<History> = {}, name = friend): Candidate =>
  ({ kind: 'friend', friend_id: friend, target_id: 'jess', user_friend: UF(uf), friend_target: FT(ft), history: H(h), names: { friend: name, target: 'Jess' } });

test('user → friend points follow the doc table', () => {
  assert.equal(userFriendTie(UF({ dm_count: 5, last_dm_at: ago(10), i_follow: true, follows_me: true }), NOW), 3);
  assert.equal(userFriendTie(UF({ dm_count: 5, last_dm_at: ago(200), i_follow: true, follows_me: true }), NOW), 2, 'old DMs fall back to follows');
  assert.equal(userFriendTie(UF({ i_follow: true, follows_me: true }), NOW), 2);
  assert.equal(userFriendTie(UF({ follows_me: true }), NOW), 1);
  assert.equal(userFriendTie(UF({ i_follow: true, friend_is_user: true }), NOW), 2, 'StanOS user +1');
  assert.equal(userFriendTie(UF(), NOW), 0);
});

test('friend → target points follow the doc table', () => {
  assert.equal(friendTargetTie(FT({ connected_before: true })), 4);
  assert.equal(friendTargetTie(FT({ target_follows_friend: true, friend_follows_target: true })), 3);
  assert.equal(friendTargetTie(FT({ target_follows_friend: true })), 2);
  assert.equal(friendTargetTie(FT({ friend_follows_target: true })), 1);
  assert.equal(friendTargetTie(FT()), 0);
});

test('availability and yes rate', () => {
  assert.equal(availability(H({ open_asks: 1 }), NOW), 0);
  assert.equal(availability(H({ last_asked_at: ago(13) }), NOW), 0.5);
  assert.equal(availability(H({ last_asked_at: ago(15) }), NOW), 1);
  assert.equal(yesRate(H()), 0.5);
  assert.equal(yesRate(H({ yes_count: 3, answered_count: 3 })), 0.8);
  assert.equal(yesRate(H({ yes_count: 0, answered_count: 2 })), 0.25);
});

test('score multiplies the four factors', () => {
  const p = score(C('priya', { dm_count: 3, last_dm_at: ago(6), i_follow: true, follows_me: true }, { target_follows_friend: true, friend_follows_target: true }), NOW);
  assert.equal(p.score, 3 * 3 * 1 * 0.5);
  assert.deepEqual(p.breakdown, { user_friend: 3, friend_target: 3, availability: 1, yes_rate: 0.5 });
});

test('reason lines match the doc examples', () => {
  const priya = score(C('priya', { dm_count: 3, last_dm_at: ago(8) }, { target_follows_friend: true, friend_follows_target: true }, {}, 'Priya'), NOW);
  assert.equal(priya.reason, 'Priya and Jess follow each other, and you DMed Priya last week.');

  const sam: Candidate = { ...C('sam', { i_follow: true, follows_me: true }, { target_follows_friend: true }, {}, 'Sam'), context: 'Sam is going tonight' };
  assert.equal(score(sam, NOW).reason, 'Jess follows Sam, and you and Sam follow each other. Sam is going tonight.');

  const direct: Candidate = { kind: 'direct', target_id: 'lena', history: H(), names: { target: 'Lena' } };
  assert.equal(score(direct, NOW).reason, 'Lena is on StanOS. No mutual friend, but StanOS can ask Lena directly.');
});

test('ranking order, drop rules and tie-breaks', () => {
  const r = rankPaths([
    C('weak', { follows_me: true }, { friend_follows_target: true }),                 // 1 × 1
    C('best', { dm_count: 9, last_dm_at: ago(2) }, { connected_before: true }),        // 3 × 4
    C('busy', { dm_count: 9, last_dm_at: ago(2) }, { connected_before: true }, { open_asks: 1 }), // open ask → 0, last
    C('none', { i_follow: true }, {}),                                                 // no friend→target tie → dropped
    C('mid_old', { dm_count: 1, last_dm_at: ago(80) }, { target_follows_friend: true }), // 3 × 2
    C('mid_new', { dm_count: 1, last_dm_at: ago(1) }, { target_follows_friend: true }),  // 3 × 2, more recent DM
  ], NOW);
  assert.deepEqual(r.map((p) => p.friend_id), ['best', 'mid_new', 'mid_old', 'weak', 'busy']);
  assert.equal(r.at(-1)!.score, 0);
});

test('a friend who says no falls; one who says yes rises', () => {
  const base = { dm_count: 2, last_dm_at: ago(5) };
  const ft = { target_follows_friend: true, friend_follows_target: true };
  const neutral = score(C('a', base, ft), NOW).score;
  const yes = score(C('a', base, ft, { yes_count: 2, answered_count: 2 }), NOW).score;
  const no = score(C('a', base, ft, { yes_count: 0, answered_count: 2 }), NOW).score;
  assert.ok(yes > neutral && neutral > no, `${yes} > ${neutral} > ${no}`);
});

test('meetings, email threads and contacts count as ties', () => {
  const ft = { target_follows_friend: true };
  const met = score(C('m', { met_count: 2, last_met_at: ago(40) }, ft, {}, 'Noor'), NOW);
  assert.equal(met.breakdown.user_friend, 3);
  assert.equal(met.reason, 'Jess follows Noor, and you met Noor recently.');
  // A meeting counts for 180 days; a DM for 90.
  assert.equal(score(C('m', { met_count: 1, last_met_at: ago(170) }, ft), NOW).breakdown.user_friend, 3);
  assert.equal(score(C('m', { met_count: 1, last_met_at: ago(190) }, ft), NOW).breakdown.user_friend, 0);
  const mail = score(C('e', { email_count: 3, last_email_at: ago(3) }, ft, {}, 'Dev'), NOW);
  assert.equal(mail.breakdown.user_friend, 3);
  assert.equal(mail.reason, 'Jess follows Dev, and you emailed Dev this week.');
  assert.equal(score(C('e', { email_count: 3, last_email_at: ago(100) }, ft), NOW).breakdown.user_friend, 0);
  const saved = score(C('c', { in_contacts: true }, ft, {}, 'Omar'), NOW);
  assert.equal(saved.breakdown.user_friend, 2);
  assert.equal(saved.reason, 'Jess follows Omar, and Omar is in your contacts.');
  // A DM still wins the reason when both are recent.
  assert.match(score(C('b', { dm_count: 1, last_dm_at: ago(2), met_count: 1, last_met_at: ago(1) }, ft, {}, 'Bo'), NOW).reason, /you DMed Bo/);
});

test('tie-break uses the latest one-to-one contact of any kind', () => {
  const ft = { target_follows_friend: true };
  const r = rankPaths([
    C('dm_old', { dm_count: 1, last_dm_at: ago(30) }, ft),
    C('met_new', { met_count: 1, last_met_at: ago(2) }, ft),
  ], NOW);
  assert.deepEqual(r.map((p) => p.friend_id), ['met_new', 'dm_old']);
});

test('a stored yes rate never rounds to 0 (Codex on #26)', () => {
  const p = score({ kind: 'direct', target_id: 't', history: { open_asks: 0, last_asked_at: null, yes_count: 0, answered_count: 5000 }, names: { target: 'T' } });
  assert.ok(p.breakdown.yes_rate > 0);
});

// What the target did toward the friend on X. Interactions only add to the friend → target tie.
const I = (i: Partial<Interactions> = {}): Interactions => ({ replies: 0, mentions: 0, quotes: 0, reposts: 0, likes: 0, last_at: ago(10), ...i });

test('interactions add to the friend → target tie, replies most and likes least', () => {
  const follows = { friend_follows_target: true };
  assert.equal(friendTargetTie(FT({ ...follows, interactions: I({ replies: 1 }) })), 3);
  assert.equal(friendTargetTie(FT({ ...follows, interactions: I({ mentions: 1 }) })), 3);
  assert.equal(friendTargetTie(FT({ ...follows, interactions: I({ quotes: 1 }) })), 2.5);
  assert.equal(friendTargetTie(FT({ ...follows, interactions: I({ reposts: 2 }) })), 2.5);
  assert.equal(friendTargetTie(FT({ ...follows, interactions: I({ likes: 1 }) })), 2);
  assert.equal(friendTargetTie(FT({ ...follows, interactions: I({ replies: 3 }) })), 3.5, 'three or more of the strongest kind adds half a point');
});

test('no interactions, or none found, leave the follow score as it was', () => {
  assert.equal(friendTargetTie(FT({ friend_follows_target: true, interactions: I() })), 1);
  assert.equal(friendTargetTie(FT({ friend_follows_target: true, interactions: null })), 1);
});

test('a route whose target replied to the friend outranks an equal route with no interactions', () => {
  const quiet = C('rohan', { i_follow: true, follows_me: true }, { friend_follows_target: true }, {}, 'Rohan');
  const replied = C('luke', { i_follow: true, follows_me: true }, { friend_follows_target: true, interactions: I({ replies: 2, likes: 3 }) }, {}, 'Luke');
  assert.deepEqual(rankPaths([quiet, replied], NOW).map((p) => p.friend_id), ['luke', 'rohan']);
});

test('the reason names the strongest interaction instead of the follow', () => {
  const r = (i: Partial<Interactions>) =>
    score(C('luke', { i_follow: true, follows_me: true }, { friend_follows_target: true, interactions: I(i) }, {}, 'Luke'), NOW).reason;
  assert.equal(r({ replies: 2, likes: 4 }), 'Jess replied to Luke twice last week, and you and Luke follow each other.');
  assert.equal(r({ mentions: 1 }), 'Jess mentioned Luke once last week, and you and Luke follow each other.');
  assert.equal(r({ quotes: 3 }), 'Jess quoted Luke 3 times last week, and you and Luke follow each other.');
  assert.equal(r({ reposts: 1 }), 'Jess reposted Luke once last week, and you and Luke follow each other.');
  assert.equal(r({ likes: 4, last_at: ago(20) }), 'Jess liked 4 of Luke\'s posts this month, and you and Luke follow each other.');
  assert.equal(r({ likes: 1, last_at: null }), 'Jess liked 1 of Luke\'s posts recently, and you and Luke follow each other.');
});

test('a past intro and knowing someone well still lead the reason over interactions', () => {
  const r = (ft: Partial<FriendTargetSignals>) => score(C('luke', { i_follow: true }, { ...ft, interactions: I({ replies: 1 }) }, {}, 'Luke'), NOW).reason;
  assert.match(r({ connected_before: true }), /^Luke has introduced people to Jess before/);
  assert.match(r({ friend_knows_target: 'well' }), /^Luke knows Jess well/);
});
