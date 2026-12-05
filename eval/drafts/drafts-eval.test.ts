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

// Qodo review fixes on #10

test('names are checked as whole words, in their roles, including the user in recipient drafts', () => {
  const ok = 'Hey Priya, Luke wants to connect with Jess about co-hosting a workshop around the Brand Deals Workshop. You and Jess follow each other. Up for it? YES or NO.';
  const issues = (t: string, k: Parameters<typeof lint>[0] = 'askFriend', ctx = c) => lint(k, t, ctx);
  assert.ok(issues(ok.replace(/Jess/g, 'Jessica')).includes('target name missing'), 'Jessica is not Jess');
  assert.ok(issues(ok.replace('Priya', 'Priyanka')).includes('friend name missing'));
  assert.ok(issues(ok.replace('Luke', 'Someone')).includes('user name missing'), 'recipient drafts must name the user');
  assert.ok(!issues(ok.replace('Luke', 'Someone'), 'proposal').includes('user name missing'), 'the user is "you" in their own proposal');
  const h = { ...c, target: '@glambyjess' };
  assert.ok(issues(ok.replace(/Jess/g, '@glambyjess2'), 'askFriend', h).includes('target name missing'));
  assert.ok(!issues(ok.replace(/Jess/g, '@glambyjess'), 'askFriend', h).includes('target name missing'));
});

test('every link must be the tracked link, with or without a scheme', () => {
  const blurb = "Hey Jess! Want to introduce you to Luke, Toronto creator, 40K on Instagram. They'd love to talk about co-hosting a workshop. They're thinking the Brand Deals Workshop (https://stanos.app/r/Abc123_xYz). Happy to make a group chat if you're up for it.";
  assert.deepEqual(lint('forwardBlurb', blurb, c), []);
  assert.ok(lint('forwardBlurb', blurb + ' Also see https://evil.example/x.', c).includes('untracked link'), 'extra link beside the tracked one');
  assert.ok(lint('forwardBlurb', blurb + ' More at example.com/x.', c).includes('untracked link'), 'scheme-less link');
  assert.ok(!lint('forwardBlurb', blurb.replace('Luke,', 'Luke (@luke.makes),'), c).includes('untracked link'), 'an @handle with a dot is not a link');
});

test('private signals are caught for any friend and as excerpts of the reason', () => {
  const ctx = { ...c, friend: 'Omar', reason: 'Omar and Jess follow each other, and you DMed Omar last week.' };
  const base = 'Hey Omar, Luke wants to connect with Jess about co-hosting a workshop around the Brand Deals Workshop. You and Jess follow each other. Up for it? YES or NO.';
  assert.deepEqual(lint('askFriend', base, ctx), []);
  assert.ok(lint('askFriend', base.replace('Up for it?', 'Luke direct messages you a lot. Up for it?'), ctx).includes("leaks the user's private signals to someone else"));
  const excerpt = base.replace('Up for it?', 'Since you DMed Omar, up for it?');
  assert.ok(lint('askFriend', excerpt, ctx).includes('reason line (for the user only) sent to someone else'), 'excerpt of the reason');
  const follows = { ...ctx, reason: 'Omar follows Jess, and you follow Omar.' };
  const leak = 'Hi Jess, Omar wants to introduce you to Luke about co-hosting a workshop around the Brand Deals Workshop, and you follow Omar. Want me to put you in a group chat? YES or NO.';
  assert.ok(lint('askTarget', leak, follows).includes('reason line (for the user only) sent to someone else'), 'a non-DM private clause, another friend');
});

test('the matrix covers drafts with and without a user blurb', () => {
  const m = matrix();
  assert.ok(m.some((x) => x.c.user_blurb) && m.some((x) => !x.c.user_blurb));
  assert.ok(m.some((x) => !x.c.user_blurb && x.kinds.includes('forwardBlurb')));
  assert.ok(m.some((x) => !x.c.user_blurb && !x.c.friend && x.kinds.includes('askTarget')));
});

test('survey: no presumed friendship, visible storage and copy failures', async () => {
  const { ITEMS } = await import('./make-survey.ts');
  const target = ITEMS.find((i) => i.id === 'target-via-friend')!;
  assert.doesNotMatch(target.role, /friend of yours|friends/i);
  assert.match(target.role, /follow each other/);
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('./survey.html', import.meta.url), 'utf8');
  assert.match(html, /NOT saved: copy them before closing/);
  assert.match(html, /couldn't be saved on this device/);
  assert.match(html, /Couldn't copy automatically/);
  assert.match(html, /<textarea id="out"/);
  assert.doesNotMatch(html, /catch \{\}/, 'no silently swallowed errors');
});

test("Fisher's exact test: 4/8 vs 8/8 is not a winner; a big gap is", async () => {
  const { fisherExact, summarise, ALPHA } = await import('./analyze.ts');
  assert.ok(Math.abs(fisherExact(4, 4, 8, 0) - 0.0769) < 0.001, String(fisherExact(4, 4, 8, 0)));
  const mk = (variant: 'A' | 'B', yes: 'yes' | 'no') => ({ at: '', answers: [{ item: 'x', variant, yes, clear: 'yes' as const, off: '' }] });
  const rs = [...Array(4)].map(() => mk('A', 'yes')).concat([...Array(4)].map(() => mk('A', 'no')), [...Array(8)].map(() => mk('B', 'yes')));
  const [r] = summarise(rs);
  assert.equal(r.verdict, 'no clear difference');
  assert.ok(r.p > ALPHA);
  assert.equal(ALPHA, 0.0125);
});
