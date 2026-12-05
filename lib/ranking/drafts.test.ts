import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askFriend, askTarget, forwardBlurb, proposal } from './drafts.ts';
import type { DraftContext } from './drafts.ts';

const c: DraftContext = {
  user: 'Luke',
  friend: 'Priya',
  target: 'Jess',
  reason: 'Priya and Jess follow each other, and you DMed Priya last week.',
  purpose: 'co-hosting a workshop',
  offer: { title: 'the Brand Deals Workshop', url: 'https://stan.store/x' },
  user_blurb: 'Toronto creator, 40K on Instagram',
  link: 'https://stanos.app/r/abc12345',
  alternatives: 2,
};

test('proposal to the user', () => {
  assert.equal(proposal(c), 'Priya and Jess follow each other, and you DMed Priya last week. Ask Priya to introduce you to Jess? YES or NO. (2 other paths if not.)');
  const direct = proposal({ ...c, friend: undefined, reason: 'Lena is on StanOS. No mutual friend, but StanOS can ask Lena directly.', target: 'Lena', alternatives: 0 });
  assert.equal(direct, 'Lena is on StanOS. No mutual friend, but StanOS can ask Lena directly. Want me to ask Lena about co-hosting a workshop? YES or NO.');
});

test('ask to the friend names the offer', () => {
  assert.equal(askFriend(c), 'Hey Priya, Luke wants to connect with Jess about co-hosting a workshop around the Brand Deals Workshop. You know Jess, so an intro from you would mean a lot. Up for it? YES or NO.');
});

test('ask to the target, via a friend and direct', () => {
  assert.equal(askTarget(c), 'Hi Jess, Priya wants to introduce you to Luke (Toronto creator, 40K on Instagram) about co-hosting a workshop around the Brand Deals Workshop. Want me to put you in a group chat? YES or NO.');
  assert.match(askTarget({ ...c, friend: undefined }), /^Hi Jess, Luke \(Toronto creator, 40K on Instagram\) would like to connect with you/);
});

test('forward blurb carries the tracked link', () => {
  assert.equal(forwardBlurb(c), "Hey Jess! Want to introduce you to Luke, Toronto creator, 40K on Instagram. They'd love to talk about co-hosting a workshop. They're thinking the Brand Deals Workshop (https://stanos.app/r/abc12345). Happy to make a group chat if you're up for it.");
});

test('every draft fits in a text', () => {
  for (const s of [proposal(c), askFriend(c), askTarget(c), forwardBlurb(c)]) assert.ok(s.length <= 320, `${s.length}: ${s}`);
});
