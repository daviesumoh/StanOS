import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCandidates } from './build-candidates.ts';
import { evalTarget, summarise, validateLabelFile } from './metrics.ts';
import type { LabelledTarget } from './metrics.ts';
import { pairedDiff, report, runAll } from './run.ts';
import { VARIANTS, followWeight } from './variants.ts';
import type { EvalCandidate } from './variants.ts';
import { rankPaths, score } from '../../lib/ranking/rank.ts';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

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


// ---- Qodo review fixes ----

test('fix 1: baseline orders exactly like production rankPaths (rounding and DM tie-break)', () => {
  // Same score, different DM dates: production prefers the more recent DM, not the friend id.
  const cs = [
    cand('a_old', { dm_count: 1, last_dm_at: ago(60) }, { target_follows_friend: true }),
    cand('z_new', { dm_count: 1, last_dm_at: ago(2) }, { target_follows_friend: true }),
    cand('m_yes', { i_follow: true, follows_me: true }, { target_follows_friend: true, friend_follows_target: true }, { history: { open_asks: 0, last_asked_at: null, yes_count: 1, answered_count: 2 } }),
    cand('b_yes', { i_follow: true, follows_me: true }, { target_follows_friend: true, friend_follows_target: true }, { history: { open_asks: 0, last_asked_at: null, yes_count: 0, answered_count: 0 } }),
  ];
  const prod = rankPaths(cs.map((c) => ({ kind: 'friend' as const, friend_id: c.friend_id, target_id: 't', user_friend: c.user_friend, friend_target: c.friend_target, history: c.history, names: { target: 'T' } })), NOW).map((p) => p.friend_id);
  const t = { target_id: 't', target_name: 'T', candidates: cs.map((c) => ({ ...c, label: 'ask' as const })) };
  const ev = evalTarget(t, VARIANTS.baseline.score, NOW)!.order.map((o) => o.friend_id);
  assert.deepEqual(ev, prod);
  assert.equal(ev.indexOf('z_new') < ev.indexOf('a_old'), true, 'recent DM wins the tie');
});

test('fix 2: all-"no" targets still count for top1=no', () => {
  const allNo = labelled([[cand('n', { i_follow: true }, { friend_follows_target: true }), 'no']]);
  const r = evalTarget(allNo, VARIANTS.baseline.score, NOW)!;
  assert.ok(r, 'kept, not dropped');
  assert.equal(r.no_in_top1, true);
  assert.equal(r.ndcg3, null, 'NDCG undefined without a good order');
  const nobody = labelled([[cand('n', {}, { friend_follows_target: true }), 'no']]); // user→friend 0: not suggested
  const r2 = evalTarget(nobody, VARIANTS.baseline.score, NOW)!;
  assert.equal(r2.no_in_top1, false);
  const s = summarise([r, r2]);
  assert.equal(s.targets, 2);
  assert.equal(s.no_in_top1, 0.5);
  assert.equal(s.ndcg3, null);
});

test('fix 5: recall is undefined without "ask" labels and averaged only over eligible targets', () => {
  const noAsks = labelled([[cand('m', { i_follow: true }, { friend_follows_target: true }), 'maybe']]);
  const withAsk = labelled([
    [cand('g', { dm_count: 1, last_dm_at: ago(2) }, { target_follows_friend: true }), 'ask'],
    [cand('c', {}, { target_follows_friend: true }, { in_contacts: true }), 'ask'], // not suggested by baseline
  ]);
  const a = evalTarget(noAsks, VARIANTS.baseline.score, NOW)!;
  const b = evalTarget(withAsk, VARIANTS.baseline.score, NOW)!;
  assert.equal(a.ask_recall, null);
  const s = summarise([a, b]);
  assert.equal(s.ask_recall, 0.5, 'not (1 + 0.5) / 2');
  assert.equal(s.ask_recall_targets, 1);
  assert.equal(summarise([a]).ask_recall, null);
});

test('fix 3: the runner rejects incomplete or invalid label files', () => {
  const ok = { complete: true, candidate_count: 1, targets: [{ target_id: 't', target_name: 'T', candidates: [{ ...cand('a', {}, {}), label: 'ask' }] }] };
  assert.equal(validateLabelFile(ok).length, 1);
  assert.throws(() => validateLabelFile({ ...ok, complete: undefined }), /not complete/);
  assert.throws(() => validateLabelFile({ ...ok, candidate_count: 2 }), /candidate_count/);
  assert.throws(() => validateLabelFile({ ...ok, targets: [{ ...ok.targets[0], candidates: [{ ...cand('a', {}, {}), label: 'yes' }] }] }), /no valid label/);
  assert.throws(() => validateLabelFile({ ...ok, targets: [] }), /no targets/);
});

// label-logic.js is a classic browser script; run it in a sandbox.
const logic = (() => {
  const ctx: Record<string, unknown> = {};
  (ctx as { globalThis: unknown }).globalThis = ctx;
  runInNewContext(readFileSync(new URL('./label-logic.js', import.meta.url), 'utf8'), ctx);
  return ctx.LabelLogic as {
    datasetKey(d: unknown): string; storageKey(d: string, l: string): string; isComplete(d: unknown, l: Record<string, string>): boolean;
    buildOutput(d: unknown, l: Record<string, string>, who: string): { complete: boolean; candidate_count: number; targets: { candidates: { label: string }[] }[] };
  };
})();
const dataA = { generated_at: '2026-12-05T10:00:00Z', targets: [{ target_id: 't', target_name: 'T', candidates: [cand('a', {}, {}), cand('b', {}, {})] }] };

test('fix 3: the label page only builds a file when every candidate is labelled', () => {
  assert.equal(logic.isComplete(dataA, { 't|a': 'ask' }), false);
  assert.throws(() => logic.buildOutput(dataA, { 't|a': 'ask' }, 'Luke'), /Label every candidate/);
  const out = logic.buildOutput(dataA, { 't|a': 'ask', 't|b': 'no' }, 'Luke');
  assert.equal(out.complete, true);
  assert.equal(out.candidate_count, 2);
  assert.deepEqual(out.targets[0].candidates.map((c) => c.label), ['ask', 'no']);
  assert.equal(validateLabelFile(JSON.parse(JSON.stringify(out))).length, 1, 'page output passes the runner');
});

test('fix 4: saved progress is keyed per dataset and per labeller', () => {
  const dataB = { ...dataA, generated_at: '2026-12-06T10:00:00Z' };
  const dataC = { ...dataA, targets: [{ ...dataA.targets[0], candidates: [cand('a', {}, {})] }] };
  const k = logic.datasetKey(dataA);
  assert.notEqual(k, logic.datasetKey(dataB), 'a new candidates file is a new dataset');
  assert.notEqual(k, logic.datasetKey(dataC));
  assert.equal(k, logic.datasetKey(JSON.parse(JSON.stringify(dataA))), 'stable for the same file');
  assert.notEqual(logic.storageKey(k, 'Luke'), logic.storageKey(k, 'Rohan'));
  assert.equal(logic.storageKey(k, ' Luke '), logic.storageKey(k, 'luke'));
  const html = readFileSync(new URL('./label.html', import.meta.url), 'utf8');
  assert.match(html, /Resume<\/button>/);
  assert.match(html, /Start fresh<\/button>/);
  assert.doesNotMatch(html, /stanos-labels-v1/, 'no shared global key');
});

test('fix 6: README creates the data folder and uses root-relative paths', () => {
  const md = readFileSync(new URL('./README.md', import.meta.url), 'utf8');
  assert.match(md, /mkdir -p eval\/ranking\/data/);
  for (const m of md.matchAll(/`node eval\/ranking\/[^`]+`/g)) {
    assert.doesNotMatch(m[0], /(^|\s)data\//, `bare data/ path in: ${m[0]}`);
  }
});
