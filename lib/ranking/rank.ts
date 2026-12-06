// Ranking (issue #3, tasks 1 and 10). Implements docs/3-agent-and-ranking.md:
//
//   score = tie(user → friend) × tie(friend → target) × availability(friend) × yes_rate(friend)
//
// Pure: candidate paths with their signals in, scores and one-line reasons out.
// No database access; find_paths.ts reads the signals and calls this.

export type Uuid = string;

/** user → friend, from the user's `connections` row for the friend. */
export interface UserFriendSignals {
  i_follow: boolean;
  follows_me: boolean;
  dm_count: number;
  last_dm_at: string | null;
  friend_is_user: boolean;
  /** Real-world ties from imports (optional: the seed and older rows don't have them). */
  met_count?: number; // past calendar meetings with them, small ones only
  last_met_at?: string | null;
  email_count?: number; // emails both ways (only people the user has written to)
  last_email_at?: string | null;
  in_contacts?: boolean; // saved in the user's phone contacts
}

/** friend → target, from `follows` and past `intros`. */
export interface FriendTargetSignals {
  connected_before: boolean; // an earlier intro between them reached `connected`
  // null: unknown, because that following list wasn't scraped completely
  target_follows_friend: boolean | null;
  friend_follows_target: boolean | null;
  /**
   * From the friend's own synced data (they're a StanOS user): "well" = they meet or email often,
   * "some" = an email or two, "contact" = saved in their contacts. Worded only as "knows".
   */
  friend_knows_target?: 'well' | 'some' | 'contact' | null;
  /** What the target did toward the friend on X (lib/network/interactions.ts). null: not read. */
  interactions?: Interactions | null;
}

/** Counts of the target's replies, mentions, quotes and reposts of the friend, and likes of the friend's posts. */
export interface Interactions {
  replies: number;
  mentions: number;
  quotes: number;
  reposts: number;
  likes: number;
  last_at: string | null;
}

/** From the friend-availability query in docs/2-data-model.md, counted across all users. */
export interface History {
  open_asks: number;
  last_asked_at: string | null;
  yes_count: number;
  answered_count: number;
}

export interface Names {
  friend?: string;
  target: string;
}

export type Candidate =
  | {
      kind: 'friend';
      friend_id: Uuid;
      target_id: Uuid;
      user_friend: UserFriendSignals;
      friend_target: FriendTargetSignals;
      history: History; // the friend's
      names: Names;
      context?: string; // extra clause for the reason, e.g. "Sam is going tonight"
    }
  | {
      kind: 'direct'; // target is a StanOS user; StanOS asks them directly
      target_id: Uuid;
      history: History; // the target's
      names: Names;
      context?: string;
    };

export interface ScoredPath {
  friend_id: Uuid | null;
  target_id: Uuid;
  score: number;
  reason: string;
  breakdown: {
    user_friend: number;
    friend_target: number;
    availability: number;
    yes_rate: number;
  };
}

const DAY = 86_400_000;
export const DM_WINDOW_DAYS = 90;
export const COOLDOWN_DAYS = 14;
export const MET_WINDOW_DAYS = 180;
export const EMAIL_WINDOW_DAYS = 90;

const within = (at: string | null | undefined, days: number, now: Date) =>
  Boolean(at) && now.getTime() - Date.parse(at!) <= days * DAY;

/** Which recent one-to-one contact makes the user → friend tie strong, if any. */
function recentContact(s: UserFriendSignals, now: Date): 'dm' | 'met' | 'email' | null {
  if (s.dm_count > 0 && within(s.last_dm_at, DM_WINDOW_DAYS, now)) return 'dm';
  if ((s.met_count ?? 0) > 0 && within(s.last_met_at, MET_WINDOW_DAYS, now)) return 'met';
  if ((s.email_count ?? 0) > 0 && within(s.last_email_at, EMAIL_WINDOW_DAYS, now)) return 'email';
  return null;
}

/**
 * user → friend: the strongest signal, +1 if the friend is a StanOS user. A recent DM, a
 * meeting in the last 180 days, or a recent email thread all count as talking one-to-one (3).
 * Saved in the user's contacts counts like a mutual follow (2).
 */
export function userFriendTie(s: UserFriendSignals, now: Date): number {
  let p = 0;
  if (recentContact(s, now)) p = 3;
  else if ((s.i_follow && s.follows_me) || s.in_contacts) p = 2;
  else if (s.i_follow || s.follows_me) p = 1;
  if (s.friend_is_user) p += 1;
  return p;
}

/**
 * The target's strongest kind of interaction with the friend. Writing to or about someone says more
 * than amplifying them, and a like says least.
 */
function strongestInteraction(i: Interactions | null | undefined): { kind: 'reply' | 'mention' | 'quote' | 'repost' | 'like'; count: number; points: number } | null {
  if (!i) return null;
  const kinds = [
    { kind: 'reply', count: i.replies, points: 2 },
    { kind: 'mention', count: i.mentions, points: 2 },
    { kind: 'quote', count: i.quotes, points: 1.5 },
    { kind: 'repost', count: i.reposts, points: 1.5 },
    { kind: 'like', count: i.likes, points: 1 },
  ] as const;
  return kinds.find((k) => k.count > 0) ?? null;
}

/** Points interactions add: the strongest kind's, plus half a point for three or more of it. */
function interactionPoints(i: Interactions | null | undefined): number {
  const top = strongestInteraction(i);
  return top ? top.points + (top.count >= 3 ? 0.5 : 0) : 0;
}

/** friend → target: the strongest relationship signal, plus what the target did toward the friend on X. */
export function friendTargetTie(s: FriendTargetSignals): number {
  return relationshipTie(s) + interactionPoints(s.interactions);
}

function relationshipTie(s: FriendTargetSignals): number {
  if (s.connected_before) return 4;
  // Talking or meeting (from the friend's own Gmail/Calendar) beats any follow.
  if (s.friend_knows_target === 'well') return 3.5;
  if (s.target_follows_friend && s.friend_follows_target) return 3;
  if (s.target_follows_friend || s.friend_knows_target === 'some') return 2;
  if (s.friend_follows_target || s.friend_knows_target === 'contact') return 1;
  return 0;
}

export function availability(h: History, now: Date): number {
  if (h.open_asks > 0) return 0;
  if (h.last_asked_at && now.getTime() - Date.parse(h.last_asked_at) <= COOLDOWN_DAYS * DAY) return 0.5;
  return 1;
}

/** Smoothed yes rate: (yes + 1) / (answered + 2). No history → 0.5. */
export function yesRate(h: History): number {
  return (h.yes_count + 1) / (h.answered_count + 2);
}

function whenLast(last: string, now: Date): string {
  const days = Math.floor((now.getTime() - Date.parse(last)) / DAY);
  if (days <= 1) return 'yesterday';
  if (days < 7) return 'this week';
  if (days < 14) return 'last week';
  if (days < 31) return 'this month';
  return 'recently';
}

function interactionClause(top: NonNullable<ReturnType<typeof strongestInteraction>>, last: string | null, f: string, t: string, now: Date): string {
  const when = last ? whenLast(last, now) : 'recently';
  if (top.kind === 'like') return `${t} liked ${top.count} of ${f}'s posts ${when}`;
  const times = top.count === 1 ? 'once' : top.count === 2 ? 'twice' : `${top.count} times`;
  const verb = { reply: 'replied to', mention: 'mentioned', quote: 'quoted', repost: 'reposted' }[top.kind];
  return `${t} ${verb} ${f} ${times} ${when}`;
}

function friendTargetClause(s: FriendTargetSignals, f: string, t: string, now: Date): string {
  if (s.connected_before) return `${f} has introduced people to ${t} before`;
  // Never how (emails, meetings): that's the friend's private data. Only that they know them.
  if (s.friend_knows_target === 'well') return `${f} knows ${t} well`;
  const top = strongestInteraction(s.interactions);
  if (top) return interactionClause(top, s.interactions!.last_at, f, t, now);
  if (s.friend_knows_target === 'some' && !s.target_follows_friend) return `${f} knows ${t}`;
  if (s.target_follows_friend && s.friend_follows_target) return `${f} and ${t} follow each other`;
  if (s.target_follows_friend) return `${t} follows ${f}`;
  if (s.friend_follows_target) return `${f} follows ${t}`;
  return `${f} knows ${t}`;
}

function userFriendClause(s: UserFriendSignals, f: string, now: Date): string | null {
  const recent = recentContact(s, now);
  if (recent === 'dm') return `you DMed ${f} ${whenLast(s.last_dm_at!, now)}`;
  if (recent === 'met') return `you met ${f} ${whenLast(s.last_met_at!, now)}`;
  if (recent === 'email') return `you emailed ${f} ${whenLast(s.last_email_at!, now)}`;
  if (s.i_follow && s.follows_me) return `you and ${f} follow each other`;
  if (s.in_contacts) return `${f} is in your contacts`;
  if (s.follows_me) return `${f} follows you`;
  if (s.i_follow) return `you follow ${f}`;
  return null;
}

export function reason(c: Candidate, now: Date): string {
  const t = c.names.target;
  let r: string;
  if (c.kind === 'direct') {
    r = `${t} is on StanOS. No mutual friend, but StanOS can ask ${t} directly.`;
    return c.context ? `${r} ${c.context}.` : r;
  }
  const f = c.names.friend ?? 'Your friend';
  r = friendTargetClause(c.friend_target, f, t, now);
  const uf = userFriendClause(c.user_friend, f, now);
  if (uf) r += `, and ${uf}`;
  r += '.';
  if (c.context) r += ` ${c.context}.`;
  return r;
}

export function score(c: Candidate, now: Date = new Date()): ScoredPath {
  const uf = c.kind === 'friend' ? userFriendTie(c.user_friend, now) : 1;
  const ft = c.kind === 'friend' ? friendTargetTie(c.friend_target) : 1;
  const av = availability(c.history, now);
  const yr = yesRate(c.history);
  return {
    friend_id: c.kind === 'friend' ? c.friend_id : null,
    target_id: c.target_id,
    score: round(uf * ft * av * yr),
    reason: reason(c, now),
    // yes_rate is above 0 by construction; rounding mustn't make it 0 (intros_signals_shape needs > 0).
    breakdown: { user_friend: uf, friend_target: ft, availability: av, yes_rate: Math.max(0.001, round(yr)) },
  };
}

/**
 * Score and order candidates. Paths with no tie on either side are dropped. A person with an
 * open ask scores 0 and sorts last: the doc says their new ask waits, not that the path goes.
 * Ties break on the more recent one-to-one contact (DM, meeting or email), then the friend's yes count.
 */
export function rankPaths(candidates: Candidate[], now: Date = new Date()): ScoredPath[] {
  const scored = candidates
    .map((c) => ({ c, p: score(c, now) }))
    .filter(({ p }) => p.breakdown.user_friend > 0 && p.breakdown.friend_target > 0);
  const lastDm = (c: Candidate) => {
    if (c.kind !== 'friend') return 0;
    const u = c.user_friend;
    return Math.max(...[u.last_dm_at, u.last_met_at, u.last_email_at].map((t) => (t ? Date.parse(t) : 0)));
  };
  scored.sort(
    (a, b) =>
      b.p.score - a.p.score ||
      lastDm(b.c) - lastDm(a.c) ||
      b.c.history.yes_count - a.c.history.yes_count ||
      (a.p.friend_id ?? '').localeCompare(b.p.friend_id ?? ''),
  );
  return scored.map(({ p }) => p);
}

const round = (x: number) => Math.round(x * 1000) / 1000;
