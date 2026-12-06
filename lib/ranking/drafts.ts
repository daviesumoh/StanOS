// Message drafts (issue #3, task 4): proposal to the user, ask to the friend, ask to the
// target, and the forward blurb. Deterministic templates, so they're short and testable;
// the agent can rephrase, but these are the defaults and the fallback.
//
// Rules: one idea per text, under ~300 characters, first names, end with a clear YES/NO
// question when an answer is needed, name the concrete offer when there is one.

import type { ScoredPath } from './rank.ts';
import { safeFirstName, safePhrase } from './safe-text.ts';

/** " about a collab", or nothing when the request named no purpose ("I want to meet Davies"). */
const about = (c: { purpose: string }) => (c.purpose ? ` about ${c.purpose}` : '');

/** The friend -> target signal behind a path. Asks state only this, never "you know them". */
export type Tie = 'connected_before' | 'mutual_follow' | 'target_follows_friend' | 'friend_follows_target';

/** Tie from a ranked path's friend -> target points (4, 3, 2, 1 in docs/3). */
export function tieOf(p: Pick<ScoredPath, 'breakdown'>): Tie {
  const pts = p.breakdown.friend_target;
  return pts >= 4 ? 'connected_before' : pts === 3 ? 'mutual_follow' : pts === 2 ? 'target_follows_friend' : 'friend_follows_target';
}

export interface DraftContext {
  /** Two hops: the friend asks this person, who knows the target. */
  via?: string;
  user: string; // first name
  friend?: string; // first name; absent on a direct path
  target: string; // first name or @handle
  reason: string; // from ranking
  purpose: string; // short phrase: "a workshop collab", "creator partnerships at Vercel"
  offer?: { title: string; url?: string };
  user_blurb?: string; // one line about the user: "Toronto content creator, 40K on Instagram"
  user_tie?: string; // how the user knows the friend, when they share it: "Luke and Rohan have met"
  link?: string; // tracked link for the offer
  alternatives?: number; // other paths available after this one
  tie?: Tie; // required for askFriend
}

const trim = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Clean every field that came from other people before it goes into a text. */
function clean(c: DraftContext): DraftContext {
  return {
    ...c,
    user: safeFirstName(c.user),
    friend: c.friend === undefined ? undefined : safeFirstName(c.friend),
    target: c.target.startsWith('@') ? '@' + safePhrase(c.target.slice(1), 30).replace(/[^\w.]/g, '') : safeFirstName(c.target),
    reason: safePhrase(c.reason, 160),
    purpose: safePhrase(c.purpose, 60),
    offer: c.offer ? { ...c.offer, title: safePhrase(c.offer.title, 60) } : undefined,
    user_blurb: c.user_blurb === undefined ? undefined : safePhrase(c.user_blurb, 60),
    user_tie: c.user_tie === undefined ? undefined : safePhrase(c.user_tie, 60),
  };
}
const offerPhrase = (c: DraftContext) => (c.offer ? ` around ${c.offer.title}` : '');

/** StanOS → user: suggest the top path. */
export function proposal(raw: DraftContext): string {
  const c = clean(raw);
  const more = c.alternatives ? ` (${c.alternatives} other ${c.alternatives === 1 ? 'path' : 'paths'} if not.)` : '';
  if (!c.friend) return trim(`${c.reason} Want me to ask ${c.target}${about(c)}? YES or NO, or PREVIEW to see the message first.${more}`);
  if (raw.via) return trim(`${c.reason} Want me to ask ${c.friend} to pass it on? YES or NO, or PREVIEW to see the message first.${more}`);
  return trim(`${c.reason} Ask ${c.friend} to introduce you to ${c.target}? YES or NO, or PREVIEW to see the message first.${more}`);
}

/** What the data shows about friend and target, said to the friend. */
function tieLine(tie: Tie, t: string): string {
  switch (tie) {
    case 'connected_before': return `You've introduced people to ${t} before, so an intro from you would carry weight.`;
    case 'mutual_follow': return `You and ${t} follow each other, so an intro from you would carry weight.`;
    case 'target_follows_friend': return `${t} follows you, so an intro from you would carry weight.`;
    case 'friend_follows_target': return `You follow ${t}. If you know ${t} well enough to introduce them, it would mean a lot.`;
  }
}

/** StanOS → friend, in their own thread. States the observed tie, never claims more. */
export function askFriend(raw: DraftContext): string {
  const c = clean(raw);
  if (!c.friend) throw new Error('askFriend needs a friend');
  if (!c.tie) throw new Error('askFriend needs the tie, from tieOf(path)');
  return trim(
    `Hey ${c.friend}, ${c.user} wants to connect with ${c.target}${about(c)}${offerPhrase(c)}. ` +
    `${tieLine(c.tie, c.target)} Up for it? YES or NO.`,
  );
}

/** StanOS → target, after the friend's YES (or directly, on a direct path). */
export function askTarget(raw: DraftContext): string {
  const c = clean(raw);
  const who = c.user_blurb ? `${c.user} (${c.user_blurb})` : c.user;
  const via = c.friend ? `${c.friend} wants to introduce you to ${who}` : `${who} would like to connect with you`;
  const tie = c.user_tie && c.friend ? ` ${c.user_tie}.` : '';
  return trim(`Hi ${c.target}, ${via}${about(c)}${offerPhrase(c)}.${tie} Want me to put you in a group chat? YES or NO.`);
}

/** Forward blurb the friend sends wherever they already talk to the target. */
export function forwardBlurb(raw: DraftContext): string {
  const c = clean(raw);
  const who = c.user_blurb ? `${c.user}, ${c.user_blurb}` : c.user;
  const offer = c.offer ? ` They're thinking ${c.offer.title}${c.link ? ` (${c.link})` : ''}.` : '';
  return trim(
    `Hey ${c.target}! Want to introduce you to ${who}. ${c.purpose ? `They'd love to talk about ${c.purpose}.` : `They'd love to connect.`}${offer} ` +
    `Happy to make a group chat if you're up for it.`,
  );
}
