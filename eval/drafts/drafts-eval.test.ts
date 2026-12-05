import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lint, matrix, runMatrix } from './lint.ts';
import { AB } from './variants.ts';
import type { DraftContext } from '../../lib/ranking/drafts.ts';

const c: DraftContext = {
  user: 'Luke', friend: 'Priya', target: 'Jess', tie: 'mutual_follow',
  reason: 'Priya and Jess follow each other, and you DMed Priya last week.',
  purpose: 'co-hosting a workshop', offer: { title: 'the Brand Deals Workshop' },
  user_blurb: 'Toronto creator, 40K on Instagram', link: 'https://stanos.app/r/Abc123_xYz', alternatives: 2,
};

test('every current draft in the matrix passes every rule', () => {
  const { checked, found } = runMatrix();
  assert.ok(checked > 600);
  assert.deepEqual(found, []);
});

test('each rule catches the mistake it is for', () => {
  const ok = 'Hey Priya, Luke wants to connect with Jess about co-hosting a workshop around the Brand Deals Workshop. You and Jess follow each other. Up for it? YES or NO.';
  assert.deepEqual(lint('askFriend', ok, c), []);
  const has = (text: string, issue: RegExp, kind: Parameters<typeof lint>[0] = 'askFriend') =>
    assert.ok(lint(kind, text, c).some((i) => issue.test(i)), `${issue} not flagged in: ${text}`);
  has(ok + ' ' + 'x'.repeat(300), /too long/);
  has(ok.replace('Priya', 'undefined'), /template leak/);
  has(ok.replace('Up for it?', 'Up for it ?'), /stray spacing/);
  has(ok.replace(' YES or NO.', ''), /no closing YES\/NO/);
  has(ok.replace(/Jess/g, 'her'), /target name missing/);
  has(ok.replace('You and Jess follow each other.', 'You know Jess, and you two are best friends.'), /claims a relationship/);
  has(ok.replace('You and Jess follow each other.', 'Luke DMed you last week.'), /private signals/);
  has(ok + ' ' + c.reason, /reason line/);
  has(ok.replace(' around the Brand Deals Workshop', ''), /offer not named/);
  has(ok.replace('Up for it?', 'See https://evil.example Up for it?'), /untracked link/);
  has("Hey Jess! Meet Luke. They'd love to talk about co-hosting a workshop around the Brand Deals Workshop. YES or NO.", /forward blurb asks/, 'forwardBlurb');
  has('Priya knows Jess. Ask Priya to introduce you to Jess? https://stanos.app/r/Abc123_xYz YES or NO.', /tracked link sent to the user/, 'proposal');
  assert.deepEqual(lint('askFriend', ok.replace('You and Jess follow each other.', 'If you know Jess well enough, it would mean a lot.'), c), [], 'a question is not a claim');
});

test('variant B passes the same rules across the matrix', () => {
  let n = 0;
  for (const m of matrix()) {
    if (m.c.friend && m.c.tie) {
      n++;
      assert.deepEqual(lint('askFriend', AB.askFriend.B(m.c), m.c), [], AB.askFriend.B(m.c));
    }
    assert.deepEqual(lint('askTarget', AB.askTarget.B(m.c), m.c), [], AB.askTarget.B(m.c));
  }
  assert.ok(n > 100);
});

test('survey items carry both wordings, and analyze compares them', async () => {
  const { ITEMS } = await import('./make-survey.ts');
  assert.equal(ITEMS.length, 4);
  for (const it of ITEMS) assert.notEqual(it.A, it.B);
  const { summarise } = await import('./analyze.ts');
  const mk = (variant: 'A' | 'B', yes: 'yes' | 'no') => ({ at: '', answers: [{ item: 'x', variant, yes, clear: 'yes' as const, off: '' }] });
  const rs = [...Array(10)].map(() => mk('A', 'no')).concat([...Array(10)].map(() => mk('B', 'yes')));
  const [r] = summarise(rs);
  assert.equal(r.verdict, 'B wins');
  assert.equal(summarise([mk('A', 'yes'), mk('B', 'no')])[0].verdict, 'too few answers');
});
