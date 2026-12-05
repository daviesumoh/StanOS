// 60 labelled requests, written the way people actually text: lowercase, typos, slang, emoji,
// several asks at once, and vague asks that should get a clarifying question.
//
// Each case lists the fields it checks. Every case is also checked for the clarifying
// question: `clarify: true` means the parser should ask one (it can't tell who to reach);
// a case without `clarify` expects no question, since it names who to reach.
// Multi-target requests list every target (`handle` as an array, or `targets`), and a case is
// only fully right when all of them were parsed.

import type { GoalKind, Platform } from '../../lib/ranking/parse-request.ts';

export interface Expect {
  kind?: GoalKind;
  city?: string;
  niche?: string; // must be among criteria.niche
  min?: number;
  max?: number;
  platform?: Platform;
  event_url?: string;
  handle?: string | string[]; // every one among named[].handle
  org?: string; // among named[].org (case-insensitive)
  role?: string; // substring of a named[].role
  name?: string; // among named[].name
  offer?: string; // substring of offering_hint (case-insensitive)
  clarify?: boolean;
  /** Several separate targets, each a city + niche pair; all must be represented in the goal. */
  targets?: { city?: string; niche?: string }[];
}

/**
 * Tuned cases the rules parser is known to get wrong, because `requests.goal` holds a single
 * criteria object and can't represent two separate city + niche targets. Scored as failures;
 * excluded only from the regression test.
 */
export const KNOWN_GAPS = ['looking for a stylist in nyc and also a photographer in la'];

export const CASES: [string, Expect][] = [
  // Collabs: criteria
  ['I want to collab with a Toronto makeup creator, 20K to 100K followers', { kind: 'collab', city: 'Toronto', niche: 'makeup', min: 20000, max: 100000, clarify: false }],
  ['looking 4 a fitness girlie in toronto to collab w', { kind: 'collab', city: 'Toronto', niche: 'fitness', clarify: false }],
  ['collab w someone in skincare, like 10-50k', { kind: 'collab', niche: 'skincare', min: 10000, max: 50000 }],
  ['any food creators in montreal wanna do a collab? 🍜', { kind: 'collab', city: 'Montreal', niche: 'food' }],
  ['need a photographer in vancouver for a shoot', { city: 'Vancouver', niche: 'photography', clarify: false }],
  ['tiktok fashion creator in nyc w 50k+ for a lookbook collab', { kind: 'collab', city: 'New York', niche: 'fashion', min: 50000, platform: 'tiktok' }],
  ['collab with a toronto mua under 30k', { kind: 'collab', city: 'Toronto', niche: 'makeup', max: 30000 }],
  ['who can connect me w a music producer in LA', { city: 'Los Angeles', niche: 'music' }],
  ['want to cohost a run club with a fitness creator in calgary', { kind: 'collab', city: 'Calgary', niche: 'fitness' }],
  ['find me a travel creator, 100k-1M, for a brand trip collab', { kind: 'collab', niche: 'travel', min: 100000, max: 1000000 }],
  ['collab ideas w a baking account in ottawa?', { kind: 'collab', city: 'Ottawa', niche: 'food' }],
  ['tech youtuber 200k+ for a feature', { kind: 'collab', niche: 'tech', min: 200000 }],
  ['looking for a toronto skincare creator who posts a lot', { city: 'Toronto', niche: 'skincare' }],
  ['Want to do a duet with a singer in toronto on tiktok', { kind: 'collab', city: 'Toronto', niche: 'music', platform: 'tiktok' }],
  ['collab with a comedian in chicago for a sketch', { kind: 'collab', city: 'Chicago', niche: 'comedy' }],
  ['pilates instructor in toronto, active, for a collab class', { kind: 'collab', city: 'Toronto', niche: 'fitness' }],
  ['looking for a toronto creator in finance/investing to collab on a money series', { kind: 'collab', city: 'Toronto', niche: 'finance' }],
  ['collab w a makeup artist in toronto between 20,000 and 80,000 followers', { kind: 'collab', city: 'Toronto', niche: 'makeup', min: 20000, max: 80000 }],
  ['someone who does thrift fashion in montreal, 5k to 25k', { city: 'Montreal', niche: 'fashion', min: 5000, max: 25000 }],
  ['collab w a dj in miami', { kind: 'collab', city: 'Miami', niche: 'music' }],

  // Named people and handles
  ['can someone intro me to @glambyjess', { handle: 'glambyjess', clarify: false }],
  ['who knows @leerob on X', { handle: 'leerob', platform: 'x' }],
  ['intro to @fitwithkai pls 🙏', { handle: 'fitwithkai' }],
  ['want to meet Lena Park from Cohere', { name: 'Lena Park', clarify: false }],
  ['introduce me to Marcus Lee', { name: 'Marcus Lee' }],
  ['does anyone i know know @sarah.bakes', { handle: 'sarah.bakes' }],
  ['get me to @noahcooks and @mia.eats for a food collab', { kind: 'collab', handle: ['noahcooks', 'mia.eats'], niche: 'food' }],

  // Sponsors and roles at companies
  ["Get me in front of Vercel's creator partnerships team", { kind: 'sponsor', org: 'Vercel', role: 'creator partnerships', clarify: false }],
  ['who knows the head of partnerships at shopify', { kind: 'sponsor', org: 'Shopify', role: 'head of partnerships' }],
  ['connect me with the influencer marketing manager at Glossier', { org: 'Glossier', role: 'marketing manager' }],
  ['brand deal with a skincare brand, i have 30k on insta', { kind: 'sponsor', niche: 'skincare', platform: 'instagram' }],
  ['sponsorship for my podcast from a finance app', { kind: 'sponsor', niche: 'finance' }],
  ['looking for brand partnerships in fitness', { kind: 'sponsor', niche: 'fitness' }],
  ['intro to the creator lead at notion', { org: 'Notion', role: 'creator lead' }],
  ['want a sponsor for my run club, any sportswear brands', { kind: 'sponsor', niche: 'fitness' }],
  ['partnerships person at Lululemon?', { kind: 'sponsor', org: 'Lululemon', role: 'partnerships' }],

  // Events
  ['Going to this tonight: luma.com/xyz. Who should I meet?', { kind: 'event', event_url: 'luma.com/xyz', clarify: false }],
  ['https://lu.ma/ai-toronto is tonight, who there can my friends intro me to', { kind: 'event', event_url: 'https://lu.ma/ai-toronto' }],
  ['at the creator meetup rn who should i talk to', { kind: 'event', clarify: false }],
  ['going to the eventbrite.ca/e/12345 thing saturday', { kind: 'event', event_url: 'eventbrite.ca/e/12345' }],
  ['partiful.com/e/abc who do i know going', { kind: 'event', event_url: 'partiful.com/e/abc' }],
  ['conference next week in toronto, who should i meet', { kind: 'event', city: 'Toronto' }],
  ["i'm at a party, anyone here i should know?", { kind: 'event' }],

  // Sales and offers
  ['I want to promote my content planner to other creators', { kind: 'sale', offer: 'content planner' }],
  ['help me sell my preset pack to photographers', { kind: 'sale', niche: 'photography', offer: 'preset pack' }],
  ['find food creators in montreal with over 10k followers to feature my cookbook', { city: 'Montreal', niche: 'food', min: 10000, offer: 'cookbook' }],
  ['launch my course w some fitness creators in toronto', { kind: 'sale', niche: 'fitness', city: 'Toronto', offer: 'course' }],
  ['looking for buyers for my lightroom presets https://stan.store/luke/p/presets', { kind: 'sale', offer: 'lightroom presets' }],
  ['co-host a workshop around my brand deals guide with a toronto creator', { kind: 'collab', city: 'Toronto', offer: 'brand deals guide' }],

  // Messy and tricky
  ["I'm going to need a makeup artist in toronto", { city: 'Toronto', niche: 'makeup' }],
  ['TORONTO MAKEUP CREATOR 20K-100K COLLAB', { kind: 'collab', city: 'Toronto', niche: 'makeup', min: 20000, max: 100000 }],
  ['collab with a toronoto makeup creator', { kind: 'collab', niche: 'makeup' }],
  ['ig creators in sf doing ai stuff', { city: 'San Francisco', niche: 'tech', platform: 'instagram' }],
  ['looking for a stylist in nyc and also a photographer in la', { targets: [{ city: 'New York', niche: 'fashion' }, { city: 'Los Angeles', niche: 'photography' }] }],
  ['20k followers is the min, toronto, beauty', { city: 'Toronto', niche: 'beauty', min: 20000 }],

  // Vague: should ask a question
  ['help', { clarify: true }],
  ['hi', { clarify: true }],
  ['i want to grow', { clarify: true }],
  ['can you help me find someone', { clarify: true }],
  ['who should i talk to', { clarify: true }],
];

/**
 * Held out: written after the rules parser was tuned on CASES, and never tuned against.
 * The honest estimate of how the rules parser does on new texts.
 */
export const HELD_OUT: [string, Expect][] = [
  ['yo whos a good toronto nail artist to collab with', { kind: 'collab', city: 'Toronto', clarify: false }],
  ['need intros to skincare creators around 15k-40k on tiktok', { niche: 'skincare', min: 15000, max: 40000, platform: 'tiktok' }],
  ['can u get me an intro to @thedailybake', { handle: 'thedailybake' }],
  ['who do i know at Spotify in creator partnerships', { org: 'Spotify', kind: 'sponsor' }],
  ['heading to lu.ma/design-night later, who should i find there', { kind: 'event', event_url: 'lu.ma/design-night' }],
  ['want to pitch my ebook to fitness coaches in vancouver', { niche: 'fitness', city: 'Vancouver', offer: 'ebook' }],
  ['looking for montreal food bloggers, at least 25k', { city: 'Montreal', niche: 'food', min: 25000 }],
  ['intro me to Priya Shah please', { name: 'Priya Shah' }],
  ['any yoga teachers in calgary i could do a workshop with', { kind: 'collab', city: 'Calgary', niche: 'fitness' }],
  ['brand deal w a tech company, i do ai explainers', { kind: 'sponsor', niche: 'tech' }],
  ['find me a videographer in toronto under 10k', { city: 'Toronto', niche: 'photography', max: 10000 }],
  ['who should i meet', { clarify: true }],
  ['im bored lol', { clarify: true }],
  ['collab w beauty girlies in nyc 30k+', { kind: 'collab', city: 'New York', niche: 'beauty', min: 30000 }],
  ['hosting a pop-up, need a dj in toronto', { city: 'Toronto', niche: 'music' }],
];
