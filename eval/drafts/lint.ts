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
/** Words that only come from the user's private data (DMs, how recently they talked). */
const PRIVATE_WORDS = /\b(DM(ed|s|ing)?|direct messages?|you (DMed|messaged|texted)|last week|yesterday|this week|this month)\b/i;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Name present as a whole word (or a whole @handle), not inside a longer name. */
export function hasName(text: string, name: string | undefined): boolean {
  if (!name) return false;
  if (name.startsWith('@')) return new RegExp(`(^|[^\\w.@])${esc(name)}(?!\\w)`, 'i').test(text);
  const first = name.split(' ')[0];
  return new RegExp(`(?<![\\p{L}\\p{N}'-])${esc(first)}(?![\\p{L}\\p{N}-])`, 'u').test(text);
}

/** Every link-looking thing, with or without a scheme, but not @handles like @sarah.bakes. */
export function links(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(?<![@\w.])(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:\/[^\s)"']*)?/gi)) {
    out.push(m[0].replace(/[.,!?;:]+$/, ''));
  }
  return out;
}
const normLink = (u: string) => u.toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');

/**
 * Clauses of the reason line about the user's own private ties ("you DMed Priya last week",
 * "you follow Omar"). The reason is for the user only; none of these may reach anyone else.
 */
export function privateClauses(reason: string): string[] {
  return reason
    .split(/[.;,]|\band\b/i)
    .map((x) => x.trim())
    .filter((x) => /\byou\b/i.test(x) && x.split(/\s+/).length >= 3);
}

export function lint(kind: Kind, text: string, c: DraftContext): string[] {
  const issues: string[] = [];
  const toOthers = kind !== 'proposal';
  if (text.length > MAX_LEN) issues.push(`too long (${text.length} > ${MAX_LEN})`);
  if (/\b(undefined|null|NaN)\b|\[object/.test(text)) issues.push('template leak (undefined/null)');
  if (/ {2,}| [,.?!]/.test(text)) issues.push('stray spacing');
  if (/\.\./.test(text.replace(/\.\.\./g, ''))) issues.push('double full stop');
  const endsWithAnswer = /YES or NO\.?(\s*\(.*\))?$/.test(text) || /YES or NO\?$/.test(text);
  if (ASKS_FOR_ANSWER.includes(kind) && !endsWithAnswer) issues.push('no closing YES/NO question');
  if (kind === 'forwardBlurb' && /YES or NO/.test(text)) issues.push('forward blurb asks for a StanOS YES/NO');
  // Names in their roles, as whole words: "Jess" must not pass because "Jessica" is there.
  if (!hasName(text, c.target)) issues.push('target name missing');
  if (c.friend && kind !== 'forwardBlurb' && !hasName(text, c.friend)) issues.push('friend name missing');
  if (toOthers && !hasName(text, c.user)) issues.push('user name missing');
  if (toOthers && UNSUPPORTED.test(text)) issues.push('claims a relationship the data does not show');
  if (toOthers && PRIVATE_WORDS.test(text)) issues.push("leaks the user's private signals to someone else");
  const lower = text.toLowerCase();
  // A leaked excerpt can be shorter than the clause: match its first three words ("you DMed Omar").
  const excerpt = (cl: string) => cl.toLowerCase().split(/\s+/).slice(0, 3).join(' ');
  if (toOthers && (text.includes(c.reason) || privateClauses(c.reason).some((cl) => lower.includes(excerpt(cl))))) {
    issues.push('reason line (for the user only) sent to someone else');
  }
  if (c.offer && (kind === 'askFriend' || kind === 'askTarget' || kind === 'forwardBlurb') && !text.includes(c.offer.title)) issues.push('offer not named');
  // Every link must be exactly the tracked link; any other, with or without https://, fails.
  const allowed = c.link ? normLink(c.link) : null;
  if (links(text).some((u) => normLink(u) !== allowed)) issues.push('untracked link');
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
  const blurbs = ['Toronto creator, 40K on Instagram', undefined];
  for (const n of names) for (const tie of ties) for (const offer of offers) for (const alternatives of [0, 1, 3]) for (const user_blurb of blurbs) {
    const base: DraftContext = {
      ...n, tie, offer, alternatives,
      reason: `${n.friend} and ${n.target} follow each other, and you DMed ${n.friend} last week.`,
      purpose: 'co-hosting a workshop',
      user_blurb,
      link: offer ? 'https://stanos.app/r/Abc123_xYz' : undefined,
    };
    const b = user_blurb ? 'blurb' : 'no-blurb';
    out.push({ label: `${n.target}/${tie}/${offer ? 'offer' : 'no-offer'}/${alternatives}/${b}`, c: base, kinds: ['proposal', 'askFriend', 'askTarget', 'forwardBlurb'] });
    out.push({
      label: `direct/${n.target}/${offer ? 'offer' : 'no-offer'}/${b}`,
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
