// Automatic checks on every outgoing draft. Each rule is something a person would notice in a
// real text: too long, no clear question, a wrong or missing name, a claim the data doesn't
// support, or a private detail sent to someone who shouldn't see it.
//
// Usage: node eval/drafts/lint.ts   (runs the full matrix and prints any issues)

import { askFriend, askTarget, forwardBlurb, proposal } from '../../lib/ranking/drafts.ts';
import type { DraftContext, Tie } from '../../lib/ranking/drafts.ts';

export type Kind = 'proposal' | 'askFriend' | 'askTarget' | 'forwardBlurb';
export const DRAFTS: Record<Kind, (c: DraftContext) => string> = { proposal, askFriend, askTarget, forwardBlurb };

export const MAX_LEN = 320;
const ASKS_FOR_ANSWER: Kind[] = ['proposal', 'askFriend', 'askTarget'];

/** Claims about the friend–target relationship that ranking can never establish. */
// "If you know Jess well enough" is a question, not a claim, so a preceding "if" is allowed.
const UNSUPPORTED = /(?<!\bif )\b(you know (him|her|them|\w+) (well|personally)|you know \w+[,.])|\b(best friends?|bestie|close friends?|loves? (your|my|his|her|their) work)\b/i;
/** Signals from the user's private data. Fine in the user's own thread, never in someone else's. */
const PRIVATE = /\b(DM(ed|s)?|messag(ed|es) (you|priya|them)|you (DMed|messaged)|last week|yesterday|this week)\b/i;

export function lint(kind: Kind, text: string, c: DraftContext): string[] {
  const issues: string[] = [];
  if (text.length > MAX_LEN) issues.push(`too long (${text.length} > ${MAX_LEN})`);
  if (/\b(undefined|null|NaN)\b|\[object/.test(text)) issues.push('template leak (undefined/null)');
  if (/ {2,}| [,.?!]/.test(text)) issues.push('stray spacing');
  if (/\.\./.test(text.replace(/\.\.\./g, ''))) issues.push('double full stop');
  const endsWithAnswer = /YES or NO\.?(\s*\(.*\))?$/.test(text) || /YES or NO\?$/.test(text);
  if (ASKS_FOR_ANSWER.includes(kind) && !endsWithAnswer) issues.push('no closing YES/NO question');
  if (kind === 'forwardBlurb' && /YES or NO/.test(text)) issues.push('forward blurb asks for a StanOS YES/NO');
  const target = c.target.startsWith('@') ? c.target : c.target.split(' ')[0];
  if (!text.includes(target)) issues.push('target name missing');
  if (c.friend && kind !== 'forwardBlurb' && !text.includes(c.friend.split(' ')[0])) issues.push('friend name missing');
  if (kind !== 'proposal' && UNSUPPORTED.test(text)) issues.push('claims a relationship the data does not show');
  if (kind !== 'proposal' && PRIVATE.test(text)) issues.push("leaks the user's private signals to someone else");
  if (kind !== 'proposal' && text.includes(c.reason)) issues.push('reason line (for the user only) sent to someone else');
  if (c.offer && (kind === 'askFriend' || kind === 'askTarget' || kind === 'forwardBlurb') && !text.includes(c.offer.title)) issues.push('offer not named');
  if (/https?:\/\//.test(text) && !(c.link && text.includes(c.link))) issues.push('untracked link');
  if (kind === 'proposal' && c.link && text.includes(c.link)) issues.push('tracked link sent to the user instead of the target');
  return issues;
}

/** Every combination that changes the text: tie, offer, direct path, names, alternatives. */
export function matrix(): { label: string; c: DraftContext; kinds: Kind[] }[] {
  const ties: Tie[] = ['connected_before', 'mutual_follow', 'target_follows_friend', 'friend_follows_target'];
  const names = [
    { user: 'Luke', friend: 'Priya', target: 'Jess' },
    { user: 'Alexandria', friend: 'Maximiliana', target: 'Christabella-Rose' },
    { user: 'Luke', friend: 'Priya', target: '@glambyjess' },
  ];
  const offers = [undefined, { title: 'the Brand Deals Workshop' }, { title: 'Content Planner 2027: 52 weeks of post ideas for creators' }];
  const out: { label: string; c: DraftContext; kinds: Kind[] }[] = [];
  for (const n of names) for (const tie of ties) for (const offer of offers) for (const alternatives of [0, 1, 3]) {
    const base: DraftContext = {
      ...n, tie, offer, alternatives,
      reason: `${n.friend} and ${n.target} follow each other, and you DMed ${n.friend} last week.`,
      purpose: 'co-hosting a workshop',
      user_blurb: 'Toronto creator, 40K on Instagram',
      link: offer ? 'https://stanos.app/r/Abc123_xYz' : undefined,
    };
    out.push({ label: `${n.target}/${tie}/${offer ? 'offer' : 'no-offer'}/${alternatives}`, c: base, kinds: ['proposal', 'askFriend', 'askTarget', 'forwardBlurb'] });
    out.push({
      label: `direct/${n.target}/${offer ? 'offer' : 'no-offer'}`,
      c: { ...base, friend: undefined, tie: undefined, reason: `${n.target} is on StanOS. No mutual friend, but StanOS can ask ${n.target} directly.` },
      kinds: ['proposal', 'askTarget'],
    });
  }
  return out;
}

export function runMatrix() {
  const found: { label: string; kind: Kind; text: string; issues: string[] }[] = [];
  let checked = 0;
  for (const m of matrix()) for (const kind of m.kinds) {
    const text = DRAFTS[kind](m.c);
    checked++;
    const issues = lint(kind, text, m.c);
    if (issues.length) found.push({ label: m.label, kind, text, issues });
  }
  return { checked, found };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { checked, found } = runMatrix();
  const byIssue = new Map<string, number>();
  for (const f of found) for (const i of f.issues) byIssue.set(i, (byIssue.get(i) ?? 0) + 1);
  console.log(`${checked} drafts checked, ${found.length} with issues`);
  for (const [i, n] of byIssue) console.log(`  ${String(n).padStart(4)}  ${i}`);
  for (const f of found.slice(0, 8)) console.log(`\n[${f.kind} ${f.label}] ${f.issues.join('; ')}\n  ${f.text}`);
}
