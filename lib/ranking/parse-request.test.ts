import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRequest, parseRules, validateGoal } from './parse-request.ts';
import type { Goal } from './parse-request.ts';

// About 20 real-sounding requests (issue #3, task 2). Each lists only the fields it checks.
const CASES: [string, Partial<Goal> & { criteria?: Goal['criteria']; named?: Goal['named'] }][] = [
  ['I want to collab with a Toronto makeup creator, 20K to 100K followers. Someone I know should intro me.',
    { kind: 'collab', criteria: { city: 'Toronto', niche: ['makeup'], min_followers: 20000, max_followers: 100000 } }],
  ['Going to this tonight: luma.com/xyz. Who should I meet?', { kind: 'event', event_url: 'luma.com/xyz' }],
  ["Get me in front of Vercel's creator partnerships team.", { kind: 'sponsor', named: [{ org: 'Vercel', role: 'creator partnerships' }] }],
  ['can someone intro me to @glambyjess', { kind: 'intro', named: [{ handle: 'glambyjess' }] }],
  ['looking for a fitness creator in vancouver to co-host a run club for my training plan',
    { kind: 'collab', criteria: { city: 'Vancouver', niche: ['fitness'] }, offering_hint: 'training plan' }],
  ['who do I know that knows the head of creator partnerships at Shopify', { kind: 'sponsor', named: [{ org: 'Shopify', role: 'head of creator partnerships' }] }],
  ['need a photographer in toronto for a shoot next week', { criteria: { city: 'Toronto', niche: ['photography'] } }],
  ['collab with a skincare girl on tiktok under 50k followers', { kind: 'collab', criteria: { niche: ['skincare'], platform: 'tiktok', max_followers: 50000 } }],
  ['want to meet Lena Park from Cohere', { named: [{ name: 'Lena Park' }] }],
  ['https://lu.ma/ai-toronto-dec is tonight, who there can my friends intro me to', { kind: 'event', event_url: 'https://lu.ma/ai-toronto-dec' }],
  ['brand deal with a skincare brand, I have 30k on insta', { kind: 'sponsor', criteria: { niche: ['skincare'], platform: 'instagram' } }],
  ['find me food creators in montreal with over 10k followers to feature my cookbook', { criteria: { city: 'Montreal', niche: ['food'], min_followers: 10000 }, offering_hint: 'cookbook' }],
  ['I want to promote my content planner to other creators', { kind: 'sale', offering_hint: 'content planner' }],
  ['collab w a music producer in LA, 5k-20k followers', { kind: 'collab', criteria: { city: 'Los Angeles', niche: ['music'], min_followers: 5000, max_followers: 20000 } }],
  ['who can introduce me to @leerob on X', { named: [{ handle: 'leerob', platform: 'x' }], criteria: { platform: 'x' } }],
  ['going to the creator meetup at the AGO saturday, who should I talk to', { kind: 'event' }],
  ['fashion stylist in nyc, active, 50k+ followers, for a lookbook collab', { kind: 'collab', criteria: { city: 'New York', niche: ['fashion'], min_followers: 50000, posted_within_days: 30 } }],
  ['help', { needs_clarification: 'Who are you trying to reach? A type of creator, a named person, or a role at a company?' }],
  ['connect me with a pilates instructor in toronto who posts a lot', { criteria: { city: 'Toronto', niche: ['fitness'], posted_within_days: 30 } }],
  ['I want to sponsor-swap with a tech youtuber, 100k to 1m', { kind: 'sponsor', criteria: { niche: ['tech'], min_followers: 100000, max_followers: 1000000 } }],
];

for (const [text, want] of CASES) {
  test(`parse: ${text.slice(0, 60)}`, () => {
    const g = parseRules(text);
    for (const [k, v] of Object.entries(want)) {
      if (k === 'criteria') {
        for (const [ck, cv] of Object.entries(v as object)) {
          assert.deepEqual((g.criteria as Record<string, unknown> | undefined)?.[ck], cv, `criteria.${ck}`);
        }
      } else if (k === 'named') {
        (v as object[]).forEach((n, i) => {
          for (const [nk, nv] of Object.entries(n)) assert.equal((g.named?.[i] as Record<string, unknown> | undefined)?.[nk], nv, `named[${i}].${nk}`);
        });
      } else {
        assert.deepEqual((g as unknown as Record<string, unknown>)[k], v, k);
      }
    }
    assert.ok(validateGoal(g), 'rules output is a valid goal');
  });
}

test('LLM output is used when valid, rules when not', async () => {
  const good = async () => 'Sure: {"kind":"collab","purpose":"collab","criteria":{"city":"Toronto"}}';
  assert.equal((await parseRequest('x', good)).via, 'llm');
  const bad = async () => '{"kind":"party","purpose":""}';
  const r = await parseRequest('collab with a toronto makeup artist', bad);
  assert.equal(r.via, 'rules');
  assert.equal(r.goal.criteria?.city, 'Toronto');
  const throws = async () => { throw new Error('timeout'); };
  assert.equal((await parseRequest('help', throws)).via, 'rules');
});
